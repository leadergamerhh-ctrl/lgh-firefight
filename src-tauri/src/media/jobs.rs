//! The background job queue. Priorities: playable > export remux / separate-track WAVs > audio > analysis > render > speech > proxy > shots. At most two
//! jobs run at once and at most one heavy video job (proxy or render). Jobs report progress with measured speed
//! ("×14 real time") and an ETA; they can be paused, resumed and cancelled; unfinished jobs are written to disk
//! and restarted when the app starts again (the proxy resumes from its last finished chunk).
use crate::ffmpeg::{Cancel, RunError};
use parking_lot::{Condvar, Mutex};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Instant;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Playable,
    Remux,
    Audio,
    Analysis,
    Render,
    /// Separate tracks: one WAV per audio stream into the export folder (an export Hayden is waiting for).
    Wav,
    /// Callout: speech to text for the voice tracks (after analysis, before the proxy).
    Transcribe,
    Proxy,
    /// Cinematic Open's shot finder: last of all, and only while nothing else is waiting (it never delays other jobs).
    Shots,
    /// Music Board's library scan (songs measured one by one): like the shot finder, it never delays other jobs,
    /// unless Hayden just picked or rescanned a folder (`asked`): then it starts in the next free slot.
    Music,
    /// Music Board's elim finder on one recording's game track (Hayden asked for it, so it goes before the proxy).
    Elims,
}
impl Kind {
    fn priority(self) -> u8 {
        match self {
            Kind::Playable => 0,
            Kind::Remux => 1,
            Kind::Wav => 1,
            Kind::Audio => 2,
            Kind::Analysis => 3,
            Kind::Render => 4,
            Kind::Transcribe => 5,
            Kind::Elims => 5,
            Kind::Proxy => 6,
            Kind::Shots => 7,
            Kind::Music => 8,
        }
    }
    /// Runs only while nothing else is waiting or running.
    fn idle_only(self) -> bool {
        matches!(self, Kind::Shots | Kind::Music)
    }
    fn heavy(self) -> bool {
        matches!(self, Kind::Proxy | Kind::Render)
    }
}

/// Params of an idle-only job Hayden asked for himself.
pub fn asked() -> serde_json::Value {
    serde_json::json!({ "asked": true })
}
fn is_asked(params: &serde_json::Value) -> bool {
    params.get("asked").and_then(|v| v.as_bool()).unwrap_or(false)
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase", tag = "state", content = "detail")]
pub enum Status {
    Queued,
    Running,
    /// Waiting for a condition (playback busy, disk nearly full).
    Held(String),
    Paused,
    Done,
    Failed(String),
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub kind: Kind,
    /// Media cache key, or an export id.
    pub key: String,
    pub label: String,
    pub status: Status,
    pub progress: f64,
    /// Media milliseconds this job covers (for the "× real time" speed).
    pub media_ms: f64,
    pub speed: Option<f64>,
    pub eta_s: Option<f64>,
    pub params: serde_json::Value,
    pub note: Option<String>,
    /// What a finished job produced (an export file path), shown in the Jobs drawer.
    #[serde(default)]
    pub result: Option<String>,
}
impl Job {
    fn idle_only(&self) -> bool {
        self.kind.idle_only() && !is_asked(&self.params)
    }
    fn priority(&self) -> u8 {
        if self.kind.idle_only() && is_asked(&self.params) {
            // Before the long speech and proxy jobs: he is waiting for it.
            Kind::Render.priority()
        } else {
            self.kind.priority()
        }
    }
}

pub struct Ctx {
    pub cancel: Cancel,
    progress: Arc<dyn Fn(f64) + Send + Sync>,
    note: Arc<dyn Fn(Option<String>) + Send + Sync>,
    hold: Arc<dyn Fn(Kind) -> Option<String> + Send + Sync>,
    result: Arc<dyn Fn(String) + Send + Sync>,
    info: Arc<dyn Fn(String) + Send + Sync>,
    kind: Kind,
}
impl Ctx {
    pub fn progress(&self, f: f64) {
        (self.progress)(f.clamp(0.0, 1.0))
    }
    pub fn note(&self, s: Option<String>) {
        (self.note)(s)
    }
    pub fn set_result(&self, s: String) {
        (self.result)(s)
    }
    /// A plain-English line shown under the job while it runs (does not change its status).
    pub fn info(&self, s: String) {
        (self.info)(s)
    }
    /// Between chunks: waits while the job should hold (Hayden is playing and the CPU is busy, disk nearly full).
    pub fn wait_if_held(&self) -> Result<(), RunError> {
        let mut said = false;
        loop {
            if self.cancel.is_set() {
                return Err(RunError::Cancelled);
            }
            match (self.hold)(self.kind) {
                Some(r) => {
                    if !said {
                        self.note(Some(r));
                        said = true;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(500));
                }
                None => {
                    if said {
                        self.note(None);
                    }
                    return Ok(());
                }
            }
        }
    }
}

pub type Runner = Arc<dyn Fn(&Job, &Ctx) -> Result<(), RunError> + Send + Sync>;

struct Running {
    cancel: Cancel,
    pausing: Arc<AtomicBool>,
    started: Instant,
}

struct State {
    jobs: Vec<Job>,
    running: HashMap<String, Running>,
}

pub struct Queue {
    st: Mutex<State>,
    cv: Condvar,
    runner: Runner,
    emit: Box<dyn Fn(&[Job]) + Send + Sync>,
    last_emit: Mutex<Instant>,
    pub playing: AtomicBool,
    pub cpu_pct: AtomicU32,
    pub low_disk: AtomicBool,
    /// Callout setting "Pause while I'm playing video" (on by default).
    pub speech_waits_for_playback: AtomicBool,
    persist: Option<std::path::PathBuf>,
}

pub const MAX_RUNNING: usize = 2;

impl Queue {
    pub fn new(runner: Runner, emit: Box<dyn Fn(&[Job]) + Send + Sync>, persist: Option<std::path::PathBuf>) -> Arc<Queue> {
        let q = Arc::new(Queue {
            st: Mutex::new(State { jobs: Vec::new(), running: HashMap::new() }),
            cv: Condvar::new(),
            runner,
            emit,
            last_emit: Mutex::new(Instant::now()),
            playing: AtomicBool::new(false),
            cpu_pct: AtomicU32::new(0),
            low_disk: AtomicBool::new(false),
            speech_waits_for_playback: AtomicBool::new(true),
            persist,
        });
        if let Some(p) = &q.persist {
            if let Ok(s) = std::fs::read_to_string(p) {
                if let Ok(jobs) = serde_json::from_str::<Vec<Job>>(&crate::paths::map_moved_paths(&s)) {
                    let mut st = q.st.lock();
                    for mut j in jobs {
                        if matches!(j.status, Status::Running | Status::Held(_)) {
                            j.status = Status::Queued;
                        }
                        if matches!(j.status, Status::Queued | Status::Paused) {
                            j.speed = None;
                            j.eta_s = None;
                            st.jobs.push(j);
                        }
                    }
                }
            }
        }
        for _ in 0..MAX_RUNNING {
            let q2 = q.clone();
            std::thread::spawn(move || q2.worker());
        }
        q
    }

    fn save(&self, st: &State) {
        if let Some(p) = &self.persist {
            let keep: Vec<&Job> = st.jobs.iter().filter(|j| matches!(j.status, Status::Queued | Status::Running | Status::Paused | Status::Held(_))).collect();
            let _ = crate::paths::write_atomic(p, serde_json::to_string(&keep).unwrap_or_default().as_bytes());
        }
    }

    fn emit_now(&self, st: &State) {
        (self.emit)(&st.jobs);
        *self.last_emit.lock() = Instant::now();
    }

    pub fn snapshot(&self) -> Vec<Job> {
        self.st.lock().jobs.clone()
    }

    /// Adds a job unless the same kind is already queued or running for this key. Returns its id.
    pub fn push(&self, kind: Kind, key: &str, label: &str, media_ms: f64, params: serde_json::Value) -> String {
        let mut st = self.st.lock();
        if let Some(j) = st.jobs.iter_mut().find(|j| j.kind == kind && j.key == key && matches!(j.status, Status::Queued | Status::Running | Status::Paused | Status::Held(_))) {
            let id = j.id.clone();
            // Already in line on its own, and now he asks for it: it moves up.
            if is_asked(&params) && !is_asked(&j.params) {
                j.params = params;
                self.cv.notify_all();
            }
            return id;
        }
        let id = uuid::Uuid::new_v4().to_string();
        st.jobs.push(Job { id: id.clone(), kind, key: key.into(), label: label.into(), status: Status::Queued, progress: 0.0, media_ms, speed: None, eta_s: None, params, note: None, result: None });
        // Keep the list short: drop old finished jobs.
        let finished = st.jobs.iter().filter(|j| matches!(j.status, Status::Done | Status::Cancelled)).count();
        if finished > 40 {
            let mut drop = finished - 40;
            st.jobs.retain(|j| {
                if drop > 0 && matches!(j.status, Status::Done | Status::Cancelled) {
                    drop -= 1;
                    false
                } else {
                    true
                }
            });
        }
        self.save(&st);
        self.emit_now(&st);
        self.cv.notify_all();
        id
    }

    fn deps_done(st: &State, j: &Job) -> Result<bool, String> {
        let (dep, what) = match j.kind {
            Kind::Analysis => (Kind::Audio, "the audio tracks couldn't be read"),
            Kind::Transcribe => (Kind::Analysis, "the recording couldn't be analysed"),
            Kind::Shots => (Kind::Analysis, "the recording couldn't be analysed"),
            Kind::Elims => (Kind::Audio, "the audio tracks couldn't be read"),
            _ => return Ok(true),
        };
        match st.jobs.iter().filter(|a| a.kind == dep && a.key == j.key).last() {
            None => Ok(true),
            Some(a) => match &a.status {
                Status::Done => Ok(true),
                Status::Failed(e) => Err(format!("{what}: {e}")),
                Status::Cancelled => Err(format!("{what} (cancelled)")),
                _ => Ok(false),
            },
        }
    }

    fn next(&self, st: &mut State) -> Option<usize> {
        if st.running.len() >= MAX_RUNNING {
            return None;
        }
        let heavy_running = st.jobs.iter().any(|j| j.status == Status::Running && j.kind.heavy());
        // The shot finder and the music scan start only when no other job is waiting or running, so they never take a
        // slot from them.
        let others_busy = st.jobs.iter().any(|j| !j.idle_only() && matches!(j.status, Status::Queued | Status::Running));
        let mut best: Option<usize> = None;
        let mut fail: Vec<(usize, String)> = Vec::new();
        for (i, j) in st.jobs.iter().enumerate() {
            if j.status != Status::Queued || (j.kind.heavy() && heavy_running) || (j.idle_only() && others_busy) {
                continue;
            }
            match Self::deps_done(st, j) {
                Err(e) => fail.push((i, e)),
                Ok(false) => {}
                Ok(true) => {
                    if best.is_none_or(|b| j.priority() < st.jobs[b].priority()) {
                        best = Some(i);
                    }
                }
            }
        }
        for (i, e) in fail {
            st.jobs[i].status = Status::Failed(e);
        }
        best
    }

    fn worker(self: Arc<Self>) {
        loop {
            let (job, cancel, pausing) = {
                let mut st = self.st.lock();
                let i = loop {
                    if let Some(i) = self.next(&mut st) {
                        break i;
                    }
                    self.cv.wait(&mut st);
                };
                st.jobs[i].status = Status::Running;
                st.jobs[i].note = None;
                let cancel = Cancel::default();
                let pausing = Arc::new(AtomicBool::new(false));
                let jid = st.jobs[i].id.clone();
                st.running.insert(jid, Running { cancel: cancel.clone(), pausing: pausing.clone(), started: Instant::now() });
                self.save(&st);
                self.emit_now(&st);
                (st.jobs[i].clone(), cancel, pausing)
            };
            let me = self.clone();
            let id = job.id.clone();
            let start_progress = job.progress;
            let progress = {
                let me = me.clone();
                let id = id.clone();
                Arc::new(move |f: f64| {
                    let mut st = me.st.lock();
                    let started = st.running.get(&id).map(|r| r.started);
                    if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id) {
                        j.progress = f;
                        if let Some(t0) = started {
                            let el = t0.elapsed().as_secs_f64();
                            let done = (f - start_progress).max(0.0);
                            if el > 1.0 && done > 0.002 {
                                j.speed = Some(done * j.media_ms / 1000.0 / el);
                                j.eta_s = Some(el / done * (1.0 - f));
                            }
                        }
                    }
                    let due = me.last_emit.lock().elapsed().as_millis() >= 200;
                    if due {
                        me.emit_now(&st);
                    }
                }) as Arc<dyn Fn(f64) + Send + Sync>
            };
            let note = {
                let me = me.clone();
                let id = id.clone();
                Arc::new(move |s: Option<String>| {
                    let mut st = me.st.lock();
                    if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id) {
                        j.status = match &s {
                            Some(r) => Status::Held(r.clone()),
                            None => Status::Running,
                        };
                    }
                    me.emit_now(&st);
                }) as Arc<dyn Fn(Option<String>) + Send + Sync>
            };
            let hold = {
                let me = me.clone();
                Arc::new(move |k: Kind| me.hold_reason(k)) as Arc<dyn Fn(Kind) -> Option<String> + Send + Sync>
            };
            let result = {
                let me = me.clone();
                let id = id.clone();
                Arc::new(move |r: String| {
                    let mut st = me.st.lock();
                    if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id) {
                        j.result = Some(r);
                    }
                }) as Arc<dyn Fn(String) + Send + Sync>
            };
            let info = {
                let me = me.clone();
                let id = id.clone();
                Arc::new(move |r: String| {
                    let mut st = me.st.lock();
                    if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id) {
                        j.note = Some(r);
                    }
                    me.emit_now(&st);
                }) as Arc<dyn Fn(String) + Send + Sync>
            };
            let ctx = Ctx { cancel: cancel.clone(), progress, note, hold, result, info, kind: job.kind };
            let r = (self.runner)(&job, &ctx);
            let mut st = self.st.lock();
            st.running.remove(&id);
            if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id) {
                j.status = match r {
                    Ok(()) => {
                        j.progress = 1.0;
                        j.eta_s = None;
                        Status::Done
                    }
                    Err(RunError::Cancelled) if pausing.load(Ordering::Relaxed) => Status::Paused,
                    Err(RunError::Cancelled) => Status::Cancelled,
                    Err(RunError::Failed(e)) => Status::Failed(e),
                };
            }
            self.save(&st);
            self.emit_now(&st);
            self.cv.notify_all();
        }
    }

    /// Why a job of this kind should wait right now (heavy video jobs, and speech while Hayden plays video).
    pub fn hold_reason(&self, k: Kind) -> Option<String> {
        if k.idle_only() {
            return self.playing.load(Ordering::Relaxed).then(|| "Waiting while you play video".to_string());
        }
        if k == Kind::Transcribe {
            return (self.playing.load(Ordering::Relaxed) && self.speech_waits_for_playback.load(Ordering::Relaxed)).then(|| "Waiting while you play video".to_string());
        }
        if !k.heavy() {
            return None;
        }
        if self.low_disk.load(Ordering::Relaxed) {
            return Some("Paused: less than 5 GB free on the cache drive".into());
        }
        if k == Kind::Proxy && self.playing.load(Ordering::Relaxed) && self.cpu_pct.load(Ordering::Relaxed) > 85 {
            return Some("Waiting while you play (processor busy)".into());
        }
        None
    }

    pub fn pause(&self, id: &str) {
        let mut st = self.st.lock();
        if let Some(r) = st.running.get(id) {
            r.pausing.store(true, Ordering::Relaxed);
            r.cancel.set();
        } else if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id && j.status == Status::Queued) {
            j.status = Status::Paused;
        }
        self.save(&st);
        self.emit_now(&st);
    }

    pub fn resume(&self, id: &str) {
        let mut st = self.st.lock();
        if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id && j.status == Status::Paused) {
            j.status = Status::Queued;
        }
        self.save(&st);
        self.emit_now(&st);
        self.cv.notify_all();
    }

    pub fn cancel(&self, id: &str) {
        let mut st = self.st.lock();
        if let Some(r) = st.running.get(id) {
            r.cancel.set();
        } else if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id && matches!(j.status, Status::Queued | Status::Paused)) {
            j.status = Status::Cancelled;
        }
        self.save(&st);
        self.emit_now(&st);
        self.cv.notify_all();
    }

    /// Cancels every job for a media key (e.g. when a recording is removed from the project and the cache cleared).
    pub fn cancel_key(&self, key: &str) {
        let ids: Vec<String> = self.st.lock().jobs.iter().filter(|j| j.key == key).map(|j| j.id.clone()).collect();
        for id in ids {
            self.cancel(&id);
        }
    }

    pub fn retry(&self, id: &str) {
        let mut st = self.st.lock();
        if let Some(j) = st.jobs.iter_mut().find(|j| j.id == id && matches!(j.status, Status::Failed(_) | Status::Cancelled)) {
            j.status = Status::Queued;
            j.progress = 0.0;
        }
        self.save(&st);
        self.emit_now(&st);
        self.cv.notify_all();
    }

    /// Wakes the workers (after a hold condition changed).
    pub fn poke(&self) {
        self.cv.notify_all();
    }

    /// Blocks until no job is queued or running (CLI / tests).
    pub fn wait_idle(&self, timeout: std::time::Duration) -> bool {
        let t0 = Instant::now();
        loop {
            {
                let st = self.st.lock();
                if !st.jobs.iter().any(|j| matches!(j.status, Status::Queued | Status::Running | Status::Held(_))) {
                    return true;
                }
            }
            if t0.elapsed() > timeout {
                return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    fn queue(log: Arc<StdMutex<Vec<String>>>, fail_audio: bool) -> Arc<Queue> {
        let runner: Runner = Arc::new(move |j: &Job, ctx: &Ctx| {
            log.lock().unwrap().push(format!("{:?}:{}", j.kind, j.key));
            for i in 0..5 {
                if ctx.cancel.is_set() {
                    return Err(RunError::Cancelled);
                }
                ctx.progress(i as f64 / 5.0);
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            if fail_audio && j.kind == Kind::Audio {
                return Err(RunError::Failed("bad track".into()));
            }
            Ok(())
        });
        Queue::new(runner, Box::new(|_| {}), None)
    }

    #[test]
    fn analysis_waits_for_audio_and_priorities_hold() {
        let log = Arc::new(StdMutex::new(Vec::new()));
        let q = queue(log.clone(), false);
        q.push(Kind::Proxy, "a", "a", 1000.0, serde_json::Value::Null);
        q.push(Kind::Analysis, "a", "a", 1000.0, serde_json::Value::Null);
        q.push(Kind::Audio, "a", "a", 1000.0, serde_json::Value::Null);
        assert!(q.wait_idle(std::time::Duration::from_secs(5)));
        let l = log.lock().unwrap().clone();
        let pos = |s: &str| l.iter().position(|x| x == s).unwrap();
        assert!(pos("Audio:a") < pos("Analysis:a"), "{l:?}");
        assert!(q.snapshot().iter().all(|j| j.status == Status::Done));
    }

    #[test]
    fn failed_audio_fails_analysis_with_reason() {
        let q = queue(Arc::new(StdMutex::new(Vec::new())), true);
        q.push(Kind::Audio, "b", "b", 1000.0, serde_json::Value::Null);
        q.push(Kind::Analysis, "b", "b", 1000.0, serde_json::Value::Null);
        assert!(q.wait_idle(std::time::Duration::from_secs(5)));
        let s = q.snapshot();
        let a = s.iter().find(|j| j.kind == Kind::Analysis).unwrap();
        assert!(matches!(&a.status, Status::Failed(e) if e.contains("audio")), "{:?}", a.status);
    }

    #[test]
    fn transcribe_runs_after_analysis_and_before_proxy_and_waits_for_playback() {
        let log = Arc::new(StdMutex::new(Vec::new()));
        let q = queue(log.clone(), false);
        // The app queues speech after the analysis job exists; it must still wait for it to finish.
        q.push(Kind::Audio, "t", "t", 1000.0, serde_json::Value::Null);
        q.push(Kind::Analysis, "t", "t", 1000.0, serde_json::Value::Null);
        q.push(Kind::Transcribe, "t", "t", 1000.0, serde_json::Value::Null);
        q.push(Kind::Proxy, "t", "t", 1000.0, serde_json::Value::Null);
        assert!(q.wait_idle(std::time::Duration::from_secs(5)));
        let l = log.lock().unwrap().clone();
        let pos = |s: &str| l.iter().position(|x| x == s).unwrap();
        assert!(pos("Analysis:t") < pos("Transcribe:t"), "{l:?}");
        q.playing.store(true, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Transcribe).is_some());
        q.speech_waits_for_playback.store(false, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Transcribe).is_none());
    }

    #[test]
    fn shot_finder_runs_last_and_never_takes_a_slot_from_other_jobs() {
        let log = Arc::new(StdMutex::new(Vec::new()));
        let q = queue(log.clone(), false);
        q.push(Kind::Audio, "s", "s", 1000.0, serde_json::Value::Null);
        q.push(Kind::Analysis, "s", "s", 1000.0, serde_json::Value::Null);
        q.push(Kind::Shots, "s", "s", 1000.0, serde_json::Value::Null);
        // Work for another recording that arrives later must still go first.
        q.push(Kind::Audio, "o", "o", 1000.0, serde_json::Value::Null);
        q.push(Kind::Proxy, "o", "o", 1000.0, serde_json::Value::Null);
        assert!(q.wait_idle(std::time::Duration::from_secs(5)));
        let l = log.lock().unwrap().clone();
        assert_eq!(l.last().map(String::as_str), Some("Shots:s"), "{l:?}");
        q.playing.store(true, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Shots).is_some());
        q.playing.store(false, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Shots).is_none());
    }

    #[test]
    fn a_music_scan_he_asked_for_does_not_wait_for_the_long_jobs() {
        let order = |asks: bool| {
            let log = Arc::new(StdMutex::new(Vec::new()));
            let q = queue(log.clone(), false);
            // Both slots are taken first, so what comes next is decided by the queue alone.
            q.push(Kind::Audio, "x", "x", 1000.0, serde_json::Value::Null);
            q.push(Kind::Audio, "y", "y", 1000.0, serde_json::Value::Null);
            for k in ["1", "2", "3", "4"] {
                q.push(Kind::Transcribe, k, k, 1000.0, serde_json::Value::Null);
            }
            let first = q.push(Kind::Music, "m", "m", 0.0, serde_json::Value::Null);
            if asks {
                // The automatic scan was already in line: it moves up, it isn't queued twice.
                assert_eq!(q.push(Kind::Music, "m", "m", 0.0, asked()), first);
            }
            assert!(q.wait_idle(std::time::Duration::from_secs(5)));
            let l = log.lock().unwrap().clone();
            l.iter().position(|x| x == "Music:m").unwrap()
        };
        assert_eq!(order(false), 6);
        assert!(order(true) < 5);
    }

    #[test]
    fn duplicates_are_not_queued_and_cancel_works() {
        let q = queue(Arc::new(StdMutex::new(Vec::new())), false);
        let a = q.push(Kind::Proxy, "c", "c", 1000.0, serde_json::Value::Null);
        let b = q.push(Kind::Proxy, "c", "c", 1000.0, serde_json::Value::Null);
        assert_eq!(a, b);
        q.cancel(&a);
        assert!(q.wait_idle(std::time::Duration::from_secs(5)));
        let s = q.snapshot();
        assert!(matches!(s[0].status, Status::Cancelled | Status::Done));
    }

    #[test]
    fn heavy_jobs_hold_when_disk_low() {
        let q = queue(Arc::new(StdMutex::new(Vec::new())), false);
        q.low_disk.store(true, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Proxy).is_some());
        assert!(q.hold_reason(Kind::Audio).is_none());
        q.low_disk.store(false, Ordering::Relaxed);
        q.playing.store(true, Ordering::Relaxed);
        q.cpu_pct.store(90, Ordering::Relaxed);
        assert!(q.hold_reason(Kind::Proxy).is_some());
        assert!(q.hold_reason(Kind::Render).is_none());
    }
}
