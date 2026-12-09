//! Running the bundled speech engine (whisper.cpp's whisper-cli sidecar) on a batch of chunk WAVs. The model loads
//! once per batch. The Vulkan build (graphics chip) is tried first; if it can't start or crashes, Callout switches to
//! the processor build for the rest of the session and says so.
use crate::ffmpeg::{command, Cancel, RunError};
use serde::Deserialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

/// The disfluency prompt: nudges the model to write fillers instead of tidying them away.
pub const PROMPT: &str = "Um, uh, so, like, I mean, uh, yeah.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Model {
    /// small.en (q5_1): the default.
    Accurate,
    /// base.en: about twice as fast.
    Fast,
}
impl Model {
    pub fn file(self) -> &'static str {
        match self {
            Model::Accurate => "ggml-small.en-q5_1.bin",
            Model::Fast => "ggml-base.en.bin",
        }
    }
    fn dtw(self) -> &'static str {
        match self {
            Model::Accurate => "small.en",
            Model::Fast => "base.en",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Token {
    pub text: String,
    pub dtw_ms: f64,
    pub p: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Device {
    Vulkan,
    Cpu,
}

static MODELS_DIR: OnceLock<PathBuf> = OnceLock::new();
static VULKAN_BROKEN: AtomicBool = AtomicBool::new(false);

/// The app sets this from Tauri's resource folder at start-up.
pub fn set_models_dir(p: PathBuf) {
    let _ = MODELS_DIR.set(p);
}

pub fn models_dir() -> PathBuf {
    if let Ok(d) = std::env::var("FIREFIGHT_MODELS_DIR") {
        return PathBuf::from(d);
    }
    if let Some(d) = MODELS_DIR.get() {
        if d.exists() {
            return d.clone();
        }
    }
    if let Ok(me) = std::env::current_exe() {
        if let Some(dir) = me.parent() {
            for c in [dir.join("models"), dir.join("resources").join("models")] {
                if c.exists() {
                    return c;
                }
            }
        }
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join("models")
}

pub fn model_path(m: Model) -> Result<PathBuf, String> {
    model_path_in(&models_dir(), m)
}

pub fn model_path_in(dir: &Path, m: Model) -> Result<PathBuf, String> {
    let p = dir.join(m.file());
    if p.metadata().map(|m| m.len() > 1_000_000).unwrap_or(false) {
        Ok(p)
    } else {
        Err("Speech model missing, reinstall Firefight".into())
    }
}

pub fn engine(d: Device) -> PathBuf {
    if let Ok(dir) = std::env::var("FIREFIGHT_WHISPER_DIR") {
        let n = match d {
            Device::Vulkan => "whisper-vk",
            Device::Cpu => "whisper-cpu",
        };
        return PathBuf::from(dir).join(format!("{n}{}", std::env::consts::EXE_SUFFIX));
    }
    crate::ffmpeg::locate(match d {
        Device::Vulkan => "whisper-vk",
        Device::Cpu => "whisper-cpu",
    })
}

pub fn threads() -> usize {
    // Physical cores (half the logical ones), at most 8: leaves room for the editor and playback.
    let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    (n / 2).clamp(2, 8)
}

#[derive(Deserialize)]
struct Out {
    transcription: Vec<Seg>,
}
#[derive(Deserialize)]
struct Seg {
    tokens: Vec<Tok>,
}
#[derive(Deserialize)]
struct Tok {
    text: String,
    p: f32,
    #[serde(default)]
    t_dtw: i64,
}

/// Parses whisper-cli's full JSON (`-ojf`). DTW times are in centiseconds.
pub fn parse(json: &str) -> Result<Vec<Token>, String> {
    let o: Out = serde_json::from_str(json).map_err(|e| format!("unreadable speech engine output: {e}"))?;
    Ok(o.transcription.into_iter().flat_map(|s| s.tokens).map(|t| Token { text: t.text, dtw_ms: t.t_dtw.max(0) as f64 * 10.0, p: t.p }).collect())
}

/// Runs the engine once. Ok(true) when it says it used the graphics chip ("using Vulkan… backend").
fn run_once(exe: &Path, model: Model, model_path: &Path, wavs: &[PathBuf], cancel: &Cancel) -> Result<bool, String> {
    for w in wavs {
        let _ = crate::paths::remove_own_file(&json_for(w));
    }
    let mut c = command(exe);
    c.arg("-m").arg(model_path);
    c.args(["-t", &threads().to_string(), "-np", "-nfa", "--dtw", model.dtw(), "-ojf", "--prompt", PROMPT]);
    for w in wavs {
        c.arg("-f").arg(w);
    }
    c.stdout(Stdio::null()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("couldn't start: {e}"))?;
    let mut err = child.stderr.take().unwrap();
    let err_t = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err("cancelled".into());
        }
        match child.try_wait() {
            Ok(Some(st)) => {
                let msg = err_t.join().unwrap_or_default();
                if !st.success() {
                    let tail: String = msg.lines().rev().take(3).collect::<Vec<_>>().join(" | ");
                    return Err(format!("stopped ({st}): {tail}"));
                }
                if let Some(w) = wavs.iter().find(|w| !json_for(w).exists()) {
                    return Err(format!("wrote nothing for {}", w.display()));
                }
                return Ok(msg.contains("using Vulkan"));
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(50)),
            Err(e) => return Err(e.to_string()),
        }
    }
}

pub fn json_for(wav: &Path) -> PathBuf {
    let mut s = wav.as_os_str().to_owned();
    s.push(".json");
    PathBuf::from(s)
}

/// Runs a batch, Vulkan first. Returns the device that did the work.
pub fn run(model: Model, wavs: &[PathBuf], cancel: &Cancel) -> Result<Device, RunError> {
    let mp = model_path(model).map_err(RunError::Failed)?;
    if !VULKAN_BROKEN.load(Ordering::Relaxed) {
        let vk = engine(Device::Vulkan);
        match run_once(&vk, model, &mp, wavs, cancel) {
            Ok(true) => return Ok(Device::Vulkan),
            // The engine started but found no usable graphics chip: it ran on the processor.
            Ok(false) => {
                VULKAN_BROKEN.store(true, Ordering::Relaxed);
                return Ok(Device::Cpu);
            }
            Err(_) if cancel.is_set() => return Err(RunError::Cancelled),
            Err(_) => VULKAN_BROKEN.store(true, Ordering::Relaxed),
        }
    }
    let cpu = engine(Device::Cpu);
    match run_once(&cpu, model, &mp, wavs, cancel) {
        Ok(_) => Ok(Device::Cpu),
        Err(_) if cancel.is_set() => Err(RunError::Cancelled),
        Err(e) if !cpu.exists() => Err(RunError::Failed(format!("The speech engine is missing, reinstall Firefight ({e})"))),
        Err(e) => Err(RunError::Failed(format!("The speech engine {e}"))),
    }
}

/// For tests: forget that Vulkan failed.
pub fn reset_device() {
    VULKAN_BROKEN.store(false, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_full_json_tokens_with_dtw() {
        let j = r#"{"transcription":[{"offsets":{"from":0,"to":2000},"text":" Hi.","tokens":[
            {"text":"[_BEG_]","p":0.9,"t_dtw":-1,"offsets":{"from":0,"to":0}},
            {"text":" Hi","p":0.8,"t_dtw":31,"offsets":{"from":0,"to":500}},
            {"text":".","p":0.99,"t_dtw":45,"offsets":{"from":500,"to":600}}]}]}"#;
        let t = parse(j).unwrap();
        assert_eq!(t.len(), 3);
        assert_eq!(t[0].dtw_ms, 0.0);
        assert_eq!(t[1], Token { text: " Hi".into(), dtw_ms: 310.0, p: 0.8 });
    }
    #[test]
    fn a_missing_model_says_reinstall() {
        let e = model_path_in(Path::new("/definitely/not/here"), Model::Fast).unwrap_err();
        assert_eq!(e, "Speech model missing, reinstall Firefight");
    }
}
