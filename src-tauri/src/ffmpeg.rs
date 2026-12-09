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

/// A command with no console window on Windows and no stdin. On Linux the child is killed if the app dies
/// (on Windows, [`end_children_with_app`] does the same for every child).
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: only async-signal-safe calls (getpid before the fork; prctl and getppid in the child).
        let parent = unsafe { libc::getpid() };
        unsafe {
            c.pre_exec(move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL as libc::c_ulong, 0, 0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                // The app died between the fork and the prctl: don't start an orphan.
                if libc::getppid() != parent {
                    return Err(std::io::Error::other("the app has closed"));
                }
                Ok(())
            });
        }
    }
    c
}

/// Windows: puts the app in a job object that ends every process it starts (FFmpeg, the speech engine) when the
/// app closes, crashes or is ended from Task Manager, so nothing keeps working, or holding memory, after it.
/// Linux does this per child in [`command`]. Best effort: if Windows refuses, the app still runs.
pub fn end_children_with_app() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        use windows_sys::Win32::System::Threading::GetCurrentProcess;
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        let ok = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok != 0 {
            let _ = AssignProcessToJobObject(job, GetCurrentProcess());
        }
        // The handle stays open for the app's whole life; Windows closes it (ending the children) when the app ends.
    }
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

#[cfg(test)]
mod tests {
    #[cfg(target_os = "linux")]
    mod ends_with_app {
        use std::process::Command;
        use std::time::{Duration, Instant};

        /// Run by the test below as a separate process (the "app"): starts a long child through `command`, writes its
        /// pid to the file it was given, then waits.
        #[test]
        fn helper_parent() {
            let Ok(out) = std::env::var("FF_REAP_HELPER") else { return };
            let child = super::super::command(std::path::Path::new("sleep")).arg("60").spawn().unwrap();
            std::fs::write(&out, child.id().to_string()).unwrap();
            std::thread::sleep(Duration::from_secs(60));
        }

        #[test]
        fn a_killed_app_takes_its_helper_processes_with_it() {
            let dir = tempfile::tempdir().unwrap();
            let out = dir.path().join("child.pid");
            let mut parent = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "ffmpeg::tests::ends_with_app::helper_parent", "--test-threads=1"])
                .env("FF_REAP_HELPER", &out)
                .spawn()
                .unwrap();
            let t = Instant::now();
            let pid = loop {
                if let Some(p) = std::fs::read_to_string(&out).ok().and_then(|s| s.trim().parse::<i32>().ok()) {
                    break p;
                }
                assert!(t.elapsed() < Duration::from_secs(20), "the helper didn't start its child");
                std::thread::sleep(Duration::from_millis(20));
            };
            let alive = |p: i32| std::fs::read_to_string(format!("/proc/{p}/stat")).map(|s| !s.contains(") Z ")).unwrap_or(false);
            assert!(alive(pid));
            parent.kill().unwrap(); // SIGKILL: no clean-up code runs in the "app"
            parent.wait().unwrap();
            let t = Instant::now();
            while alive(pid) && t.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(20));
            }
            assert!(!alive(pid), "the child kept running after the app was killed");
        }
    }
}
