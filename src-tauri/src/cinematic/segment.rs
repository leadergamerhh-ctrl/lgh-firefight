//! Text behind the subject (§B7, Experimental, off by default): a small bundled salient-object model (U²-Net-p,
//! Apache-2.0 weights, see THIRD_PARTY.md) finds the character in each frame of one slot, so the title can sit between
//! the background and the character. It runs on the processor with `tract` (pure Rust, no GPU vendor needed); the
//! matte's quality is Hayden's call: one click turns the effect off.
use std::path::{Path, PathBuf};
use tract_onnx::prelude::*;

/// The model file, next to the speech models (fetched and SHA-256 checked by scripts/fetch-models.*).
pub const MODEL: &str = "u2netp.onnx";
/// The model's square input (and matte) size.
pub const SIDE: usize = 320;

pub fn model_path() -> PathBuf {
    crate::transcribe::whisper::models_dir().join(MODEL)
}

type Plan = std::sync::Arc<TypedRunnableModel>;

/// The loaded model, ready to matte 320×320 RGB frames.
pub struct Matter {
    plan: Plan,
}

impl Matter {
    pub fn load(path: &Path) -> Result<Self, String> {
        if !path.exists() {
            return Err(format!("The segmentation model is missing ({}). Reinstall Eclipse Slash.", path.display()));
        }
        let plan = tract_onnx::onnx()
            .model_for_path(path)
            .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, SIDE, SIDE]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(|e| format!("The segmentation model couldn't be loaded: {e}"))?;
        Ok(Self { plan })
    }

    /// One frame (SIDE×SIDE RGB, 8-bit) → its matte (SIDE×SIDE, 0 = background … 255 = subject).
    pub fn matte(&self, rgb: &[u8]) -> Result<Vec<u8>, String> {
        if rgb.len() != SIDE * SIDE * 3 {
            return Err("A frame for the matte has the wrong size.".into());
        }
        // The model's own preparation: scale by the frame's brightest value, then ImageNet mean and spread.
        let peak = f32::from(rgb.iter().copied().max().unwrap_or(1).max(1));
        const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
        const STD: [f32; 3] = [0.229, 0.224, 0.225];
        let input: Tensor = tract_ndarray::Array4::from_shape_fn((1, 3, SIDE, SIDE), |(_, c, y, x)| (f32::from(rgb[(y * SIDE + x) * 3 + c]) / peak - MEAN[c]) / STD[c]).into();
        let out = self.plan.run(tvec!(input.into())).map_err(|e| format!("The matte failed: {e}"))?;
        let d0 = out[0].to_plain_array_view::<f32>().map_err(|e| e.to_string())?;
        let vals: Vec<f32> = d0.iter().copied().collect();
        if vals.len() != SIDE * SIDE {
            return Err("The model returned a matte of the wrong size.".into());
        }
        let (lo, hi) = vals.iter().fold((f32::MAX, f32::MIN), |(a, b), &v| (a.min(v), b.max(v)));
        let span = (hi - lo).max(1e-6);
        Ok(vals.iter().map(|&v| (((v - lo) / span) * 255.0).round().clamp(0.0, 255.0) as u8).collect())
    }
}

/// Raw RGB frames (SIDE×SIDE each, back to back) → raw gray mattes, one per frame, in the same order, written to
/// `out` (inside the render's own cache folder). Returns the number of frames.
pub fn matte_file(m: &Matter, rgb: &Path, out: &Path, cancel: &crate::ffmpeg::Cancel, progress: &dyn Fn(f64)) -> Result<usize, String> {
    let frame = SIDE * SIDE * 3;
    let data = std::fs::read(rgb).map_err(|e| e.to_string())?;
    let total = data.len() / frame;
    if total == 0 {
        return Err("The shot gave no frames for the matte.".into());
    }
    // Frames are independent: a few workers share the model (half the cores, at most 6, like other heavy work in
    // quiet mode). Each writes its own frames' slots, so the result is the same as one frame after another.
    let workers = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).div_ceil(2).clamp(1, 6).min(total);
    let side2 = SIDE * SIDE;
    let mut mattes = vec![0u8; total * side2];
    let done = std::sync::atomic::AtomicUsize::new(0);
    let failed: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
    let per = total.div_ceil(workers);
    std::thread::scope(|sc| {
        let mut handles = Vec::new();
        for (w, (src, dst)) in data[..total * frame].chunks(per * frame).zip(mattes.chunks_mut(per * side2)).enumerate() {
            let (done, failed) = (&done, &failed);
            handles.push(sc.spawn(move || {
                for (f, d) in src.chunks_exact(frame).zip(dst.chunks_exact_mut(side2)) {
                    if cancel.is_set() || failed.lock().map(|g| g.is_some()).unwrap_or(true) {
                        return;
                    }
                    match m.matte(f) {
                        Ok(v) => d.copy_from_slice(&v),
                        Err(e) => {
                            if let Ok(mut g) = failed.lock() {
                                g.get_or_insert(format!("frame {}: {e}", w * per));
                            }
                            return;
                        }
                    }
                    done.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
            }));
        }
        while handles.iter().any(|h| !h.is_finished()) {
            progress(done.load(std::sync::atomic::Ordering::Relaxed) as f64 / total as f64);
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    });
    if cancel.is_set() {
        return Err("cancelled".into());
    }
    if let Some(e) = failed.into_inner().map_err(|e| e.to_string())? {
        return Err(e);
    }
    progress(1.0);
    crate::paths::write_atomic(out, &mattes).map_err(|e| e.to_string())?;
    Ok(total)
}
