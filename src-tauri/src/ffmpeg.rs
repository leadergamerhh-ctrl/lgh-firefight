//! Finding and running the bundled FFmpeg / FFprobe sidecars.
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone, Debug)]
pub struct Tools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub has_amf: bool,
    pub version: String,
}

pub fn locate(name: &str) -> PathBuf {
    let exe = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    if let Ok(d) = std::env::var("FIREFIGHT_FFMPEG_DIR") {
        return PathBuf::from(d).join(&exe);
    }
    // Installed: Tauri puts sidecars next to the app's exe.
    if let Ok(me) = std::env::current_exe() {
        if let Some(dir) = me.parent() {
            let p = dir.join(&exe);
            if p.exists() {
                return p;
            }
        }
    }
    // Development: src-tauri/binaries/<name>-<triple>.
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("{name}-{}{}", env!("FF_TARGET"), std::env::consts::EXE_SUFFIX));
    if dev.exists() {
        return dev;
    }
    PathBuf::from(exe)
}

/// A command with no console window on Windows and no stdin.
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

impl Tools {
    pub fn find() -> Tools {
        let ffmpeg = locate("ffmpeg");
        let ffprobe = locate("ffprobe");
        let version = command(&ffmpeg)
            .args(["-hide_banner", "-version"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).lines().next().map(|s| s.to_string()))
            .unwrap_or_else(|| "FFmpeg not found".into());
        let has_amf = command(&ffmpeg)
            .args(["-hide_banner", "-encoders"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains("h264_amf"))
            .unwrap_or(false);
        Tools { ffmpeg, ffprobe, has_amf, version }
    }

    pub fn ok(&self) -> bool {
        command(&self.ffmpeg).arg("-version").stdout(Stdio::null()).stderr(Stdio::null()).status().map(|s| s.success()).unwrap_or(false)
    }

    /// Decoder hardware acceleration flags: D3D11VA on Windows (AMD Radeon), none elsewhere.
    pub fn hwaccel(&self) -> &'static [&'static str] {
        if cfg!(windows) {
            &["-hwaccel", "d3d11va"]
        } else {
            &[]
        }
    }
}

/// Cancels a running FFmpeg when set.
#[derive(Clone, Default)]
pub struct Cancel(pub Arc<AtomicBool>);
impl Cancel {
    pub fn is_set(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
    pub fn set(&self) {
        self.0.store(true, Ordering::Relaxed)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum RunError {
    #[error("cancelled")]
    Cancelled,
    #[error("{0}")]
    Failed(String),
}

/// Runs FFmpeg with `-progress pipe:1`, reporting the processed time (ms) as it goes. Kills it when cancelled.
pub fn run_with_progress(tools: &Tools, args: &[String], cancel: &Cancel, mut on_ms: impl FnMut(f64)) -> Result<(), RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1"]).args(args);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child: Child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let stderr = child.stderr.take().unwrap();
    let err_buf = std::thread::spawn(move || {
        let mut s = String::new();
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if s.len() < 4000 {
                s.push_str(&line);
                s.push('\n');
            }
        }
        s
    });
    let out = child.stdout.take().unwrap();
    for line in BufReader::new(out).lines().map_while(Result::ok) {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) {
            if let Ok(us) = v.trim().parse::<f64>() {
                on_ms(us / 1000.0);
            }
        }
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    let err = err_buf.join().unwrap_or_default();
    if cancel.is_set() {
        return Err(RunError::Cancelled);
    }
    if st.success() {
        Ok(())
    } else {
        Err(RunError::Failed(if err.trim().is_empty() { format!("FFmpeg exited with {st}") } else { err.trim().to_string() }))
    }
}
