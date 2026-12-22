//! Looking through Hayden's music folders and measuring songs (read-only).
use super::*;
use crate::ffmpeg::{Cancel, RunError};
use crate::media::jobs::Ctx;
use crate::media::{cache, pipeline};
use std::path::Path;
use std::time::UNIX_EPOCH;

pub const EXTENSIONS: &[&str] = &["wav", "mp3", "ogg", "flac", "m4a", "aac", "aiff", "aif"];
/// Longer than this is a mix or a podcast, not a song.
pub const MAX_SONG_MS: f64 = 30.0 * 60_000.0;

pub fn is_song(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

type Found = (PathBuf, u64, u64);

/// Every song file under a folder: (path, size, modified ms). Dot-folders and links are skipped.
pub fn walk(root: &Path, recursive: bool) -> Vec<Found> {
    let mut out = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() || e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if ft.is_dir() {
                if recursive {
                    stack.push(p);
                }
            } else if ft.is_file() && is_song(&p) {
                if let Ok(m) = e.metadata() {
                    let mt = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
                    out.push((p, m.len(), mt));
                }
            }
        }
    }
    out.sort();
    out
}

pub fn signature(root: &Path, recursive: bool) -> u64 {
    let files = walk(root, recursive);
    let mut h = files.len() as u64;
    for (p, size, mt) in &files {
        for b in p.to_string_lossy().bytes() {
            h = h.wrapping_mul(1_000_003) ^ b as u64;
        }
        h = h.wrapping_mul(1_000_003).wrapping_add(size ^ mt);
    }
    // u64::MAX means "offline" to the watcher.
    h & (u64::MAX >> 1)
}

fn name_of(p: &Path) -> (String, String) {
    let s = |o: Option<&std::ffi::OsStr>| o.map(|x| x.to_string_lossy().to_string()).unwrap_or_default();
    (s(p.file_stem()), s(p.file_name()))
}

fn subdirs(root: &Path, p: &Path) -> Vec<String> {
    p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|r| r.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect()).unwrap_or_default()
}

/// Reads a new or changed file's facts (fingerprint + probe). The analysis comes later.
fn read(tools: &Tools, root: &Path, folder: &str, (p, size, mtime): &Found) -> Result<Song, String> {
    let e = pipeline::import(tools, p).map_err(|_| "not a sound file Eclipse Slash can read".to_string())?;
    let a = e.probe.audio.first().ok_or("no audio in this file")?;
    if e.probe.duration_ms > MAX_SONG_MS {
        return Err("longer than 30 minutes (a mix, not a song)".into());
    }
    let (name, file) = name_of(p);
    let mut s = Song {
        id: e.fp.content_id[..16].to_string(),
        hash: e.fp.content_id.clone(),
        key: e.fp.key.clone(),
        path: p.to_string_lossy().to_string(),
        folder_id: folder.to_string(),
        name,
        file,
        subdirs: subdirs(root, p),
        dur_ms: e.probe.duration_ms.round(),
        channels: a.channels,
        codec: a.codec.clone(),
        size: *size,
        mtime: *mtime,
        ..Default::default()
    };
    if let Some(m) = music::cached(&s.key) {
        measured(&mut s, &m);
    }
    Ok(s)
}

/// Copies the numbers the library shows and matches on from the analysis.
pub fn measured(s: &mut Song, m: &music::MusicAnalysis) {
    let m = m.clone().for_board();
    s.measured = m.version;
    s.dur_ms = m.duration_ms.round();
    s.bpm = m.bpm;
    s.confidence = (m.confidence * 1000.0).round() / 1000.0;
    s.drop_ms = m.drop_ms;
    s.energy = m.energy;
    s.energy_range = m.energy_range;
    s.brightness = m.brightness;
    s.hits = m.hits_ms.len();
    s.stops = m.stops_ms.len();
    s.line = music::thumb(&m.energy_per_beat, 24).iter().map(|v| (v * 100.0).round() / 100.0).collect();
}

/// Step 1: brings one folder's song list up to date. Unchanged files are not opened.
pub fn list(tools: &Tools, id: &str, cancel: &Cancel) -> Result<(), RunError> {
    let Some(folder) = st().lock().lib.folders.iter().find(|f| f.id == id).cloned() else { return Ok(()) };
    let root = PathBuf::from(&folder.path);
    if !root.is_dir() {
        let mut s = st().lock();
        if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == id) {
            f.offline = true;
        }
        for x in s.lib.songs.iter_mut().filter(|x| x.folder_id == id) {
            x.offline = true;
        }
        save(&s.lib);
        return Ok(());
    }
    let files = walk(&root, folder.recursive);
    let known: HashMap<String, Song> = st().lock().lib.songs.iter().filter(|x| x.folder_id == id).map(|x| (x.path.clone(), x.clone())).collect();
    let mut songs: Vec<Song> = vec![];
    let mut unreadable: Vec<Unreadable> = vec![];
    for (n, f) in files.iter().enumerate() {
        if cancel.is_set() {
            return Err(RunError::Cancelled);
        }
        let path = f.0.to_string_lossy().to_string();
        if let Some(k) = known.get(&path).filter(|k| k.size == f.1 && k.mtime == f.2) {
            songs.push(Song { offline: false, also: vec![], ..k.clone() });
            continue;
        }
        if let Some(u) = folder.unreadable.iter().find(|u| u.path == path && u.size == f.1 && u.mtime == f.2) {
            unreadable.push(u.clone());
            continue;
        }
        if n % 20 == 0 {
            st().lock().scan = Some(ScanStatus { done: n, total: files.len(), folder: folder.path.clone() });
            changed();
        }
        match read(tools, &root, id, f) {
            Ok(s) => songs.push(s),
            Err(reason) => unreadable.push(Unreadable { path, reason, size: f.1, mtime: f.2 }),
        }
    }
    let mut s = st().lock();
    if !s.lib.folders.iter().any(|f| f.id == id) {
        return Ok(()); // Removed while it was being read.
    }
    let mut all: Vec<Song> = s.lib.songs.iter().filter(|x| x.folder_id != id).cloned().collect();
    all.extend(songs);
    s.lib.songs = merge_duplicates(all);
    s.lib.songs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.path.cmp(&b.path)));
    let count = s.lib.songs.iter().filter(|x| x.folder_id == id).count();
    if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == id) {
        f.offline = false;
        f.count = count;
        f.scanned_at = Some(cache::now_ms());
        f.unreadable = unreadable;
    }
    save(&s.lib);
    Ok(())
}

/// One entry per song file content; the other places go into `also`. A copy that's online wins over one that isn't.
pub fn merge_duplicates(songs: Vec<Song>) -> Vec<Song> {
    let mut out: Vec<Song> = vec![];
    let mut at: HashMap<String, usize> = HashMap::new();
    for x in songs {
        let Some(&i) = at.get(&x.hash) else {
            at.insert(x.hash.clone(), out.len());
            out.push(x);
            continue;
        };
        if out[i].path == x.path {
            continue;
        }
        let mut also = std::mem::take(&mut out[i].also);
        if out[i].offline && !x.offline {
            also.push(std::mem::replace(&mut out[i], x).path);
        } else {
            also.push(x.path);
        }
        also.dedup();
        out[i].also = also;
    }
    out
}

/// The job: lists every folder that needs it, then measures songs one by one (waiting while a video plays).
pub fn run(tools: &Tools, ctx: &Ctx) -> Result<(), RunError> {
    let r = run_inner(tools, ctx);
    {
        let mut s = st().lock();
        s.scan = None;
        if r.is_err() {
            s.dirty.clear();
        }
        save(&s.lib);
    }
    changed();
    r
}

fn run_inner(tools: &Tools, ctx: &Ctx) -> Result<(), RunError> {
    let mut done = 0usize;
    loop {
        loop {
            let next = {
                let mut s = st().lock();
                let id = s.dirty.iter().next().cloned();
                if let Some(i) = &id {
                    s.dirty.remove(i);
                }
                id
            };
            let Some(id) = next else { break };
            list(tools, &id, &ctx.cancel)?;
            changed();
        }
        let (song, left) = {
            let s = st().lock();
            let mut todo = s.lib.songs.iter().filter(|x| !x.offline && x.measured != music::VERSION);
            let first = todo.next().cloned();
            (first, todo.count() + 1)
        };
        let Some(song) = song else {
            if st().lock().dirty.is_empty() {
                break;
            }
            continue;
        };
        ctx.wait_if_held()?;
        let total = done + left;
        st().lock().scan = Some(ScanStatus { done, total, folder: song.file.clone() });
        ctx.progress(done as f64 / total as f64);
        if done % 5 == 0 {
            changed();
        }
        let path = PathBuf::from(&song.path);
        // The cache may have been cleared since the song was listed: make its entry again first.
        let r = pipeline::import(tools, &path).and_then(|e| music::for_key_with(tools, &e.fp.key, &ctx.cancel));
        if ctx.cancel.is_set() {
            return Err(RunError::Cancelled);
        }
        let mut s = st().lock();
        match r {
            Ok(m) => {
                if let Some(x) = s.lib.songs.iter_mut().find(|x| x.hash == song.hash) {
                    measured(x, &m);
                }
            }
            Err(reason) => {
                s.lib.songs.retain(|x| x.hash != song.hash);
                if let Some(f) = s.lib.folders.iter_mut().find(|f| f.id == song.folder_id) {
                    f.count = f.count.saturating_sub(1);
                    f.unreadable.push(Unreadable { path: song.path.clone(), reason: if path.exists() { "couldn't decode this file".into() } else { reason }, size: song.size, mtime: song.mtime });
                }
            }
        }
        done += 1;
        if done % 10 == 0 {
            save(&s.lib);
        }
    }
    let n = st().lock().lib.songs.len();
    ctx.set_result(format!("{n} song{} in your music library", if n == 1 { "" } else { "s" }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mk(path: &str, hash: &str, offline: bool) -> Song {
        Song { hash: hash.into(), path: path.into(), offline, ..Default::default() }
    }
    #[test]
    fn a_song_found_twice_is_listed_once_and_the_online_copy_wins() {
        let out = merge_duplicates(vec![mk("a.wav", "h1", true), mk("b.wav", "h2", false), mk("c.wav", "h1", false), mk("d.wav", "h1", false)]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].path, "c.wav");
        assert_eq!(out[0].also, vec!["a.wav".to_string(), "d.wav".to_string()]);
    }
    #[test]
    fn walk_and_signature_follow_the_folder() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("sub")).unwrap();
        for f in ["a.wav", "b.MP3", "cover.jpg", "sub/c.aiff", ".hidden.wav"] {
            std::fs::write(d.path().join(f), b"x").unwrap();
        }
        assert_eq!(walk(d.path(), true).len(), 3);
        assert_eq!(walk(d.path(), false).len(), 2);
        let a = signature(d.path(), true);
        assert_eq!(a, signature(d.path(), true));
        std::fs::write(d.path().join("sub/d.wav"), b"y").unwrap();
        assert_ne!(a, signature(d.path(), true));
    }
}
