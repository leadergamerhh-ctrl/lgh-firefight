//! §11.5 safety checks for the Rust side.
//! 1. Every call in the app that deletes, renames, writes or copies a file is on the reviewed list below, with the
//!    reason it can only touch Firefight's own folders (or an export Hayden chose, guarded). A new call fails this
//!    test until someone reviews it and adds it here.
//! 2. The guards behave: deletes outside Firefight's folders are refused, exports never replace a recording or any
//!    existing video, project saves only write .firefight files.
use std::path::{Path, PathBuf};

const PATTERNS: &[&str] = &["remove_file(", "remove_dir(", "remove_dir_all(", "fs::rename(", "fs::write(", "fs::copy(", "File::create(", "create_new(", "set_len(", "fs::hard_link("];

/// (file, pattern, count, why it is safe)
const REVIEWED: &[(&str, &str, usize, &str)] = &[
    ("paths.rs", "remove_file(", 2, "remove_own_file (refuses anything outside Firefight's folders) and discard_partial (only names ending .firefight-part.mp4 or .firefight-part.wav)"),
    ("paths.rs", "remove_dir_all(", 1, "remove_own_dir: refuses anything outside Firefight's folders, and the root itself"),
    ("paths.rs", "fs::rename(", 3, "rename_no_clobber (fails if the target exists), write_atomic (temp file next to a file Firefight writes) and replace_own_export (a .firefight-part.wav onto a .wav in the same folder that Separate tracks or Music Board's rendered track made itself, checked against its record first)"),
    ("paths.rs", "fs::write(", 1, "write_atomic's temp file"),
    ("media/cache.rs", "fs::rename(", 1, "relink: moves one cache folder to another inside the cache"),
    ("media/audio_extract.rs", "fs::rename(", 1, "track_N.part.m4a → track_N.m4a inside the recording's cache folder"),
    ("media/proxy.rs", "fs::rename(", 2, "proxy chunk and joined proxy: .part → final inside the cache folder"),
    ("media/proxy.rs", "fs::write(", 1, "concat list inside the cache folder"),
    ("media/remux.rs", "fs::rename(", 1, "remux_video: playable.part.mp4 → playable.mp4; its only caller passes the cache folder (checked below)"),
    ("media/remux.rs", "create_new(", 1, "remux_for_premiere's temp file: create_new fails if anything is already there"),
    ("export.rs", "fs::write(", 1, "render concat list inside the render's cache work folder"),
    ("export.rs", "fs::copy(", 1, "copy_out: every finished render (quick render, intro preview, effect clips, animated cards) copied from the cache to the file Hayden chose, right after guard_output"),
];

fn src_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src")
}

fn rust_files(d: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(d).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            rust_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

/// The file's code without its `#[cfg(test)]` module (tests may make and remove their own temp files).
fn app_code(p: &Path) -> String {
    // CRLF → LF so a Windows checkout reads the same as Linux.
    let s = std::fs::read_to_string(p).unwrap().replace("\r\n", "\n");
    let s = match s.find("#[cfg(test)]\nmod tests") {
        Some(i) => s[..i].to_string(),
        None => s,
    };
    s.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

#[test]
fn every_file_mutation_in_the_app_is_reviewed() {
    let mut files = Vec::new();
    rust_files(&src_dir(), &mut files);
    let mut found = Vec::new();
    for f in &files {
        let rel = f.strip_prefix(src_dir()).unwrap().to_string_lossy().replace('\\', "/");
        let code = app_code(f);
        for pat in PATTERNS {
            let n = code.matches(pat).count();
            if n > 0 {
                found.push((rel.clone(), pat.to_string(), n));
            }
        }
    }
    let mut want: Vec<(String, String, usize)> = REVIEWED.iter().map(|(f, p, n, _)| (f.to_string(), p.to_string(), *n)).collect();
    found.sort();
    want.sort();
    assert_eq!(found, want, "a file-changing call was added or removed: review it, then update REVIEWED in tests/safety.rs");
}

#[test]
fn deletes_only_go_through_the_guarded_helpers() {
    let mut files = Vec::new();
    rust_files(&src_dir(), &mut files);
    for f in &files {
        if f.ends_with("paths.rs") {
            continue;
        }
        let code = app_code(f);
        for pat in ["remove_file(", "remove_dir(", "remove_dir_all("] {
            for (i, _) in code.match_indices(pat) {
                let before = &code[i.saturating_sub(20)..i];
                assert!(before.ends_with("remove_own_"), "{}: a raw delete call ({pat}); use paths::remove_own_file / remove_own_dir", f.display());
            }
        }
    }
}

#[test]
fn the_cache_remux_only_writes_into_the_cache() {
    let mut files = Vec::new();
    rust_files(&src_dir(), &mut files);
    let calls: Vec<String> = files.iter().flat_map(|f| app_code(f).lines().filter(|l| l.contains("remux_video(") && !l.contains("pub fn")).map(|l| l.to_string()).collect::<Vec<_>>()).collect();
    assert_eq!(calls.len(), 1, "{calls:?}");
    assert!(calls[0].contains("dir.join(\"playable.mp4\")"), "{}", calls[0]);
}

#[test]
fn guards_refuse_recordings_and_existing_videos() {
    let home = std::env::temp_dir().join(format!("firefight-safety-{}", std::process::id()));
    std::fs::create_dir_all(home.join("cache")).unwrap();
    std::env::set_var("FIREFIGHT_HOME", &home);
    let footage = std::env::temp_dir().join(format!("firefight-safety-footage-{}", std::process::id()));
    std::fs::create_dir_all(&footage).unwrap();
    let rec = footage.join("session.mkv");
    std::fs::write(&rec, b"pretend recording").unwrap();

    // Deletes: outside Firefight's folders is refused, inside is fine, the root itself never.
    assert!(firefight::paths::remove_own_file(&rec).is_err());
    assert!(firefight::paths::remove_own_dir(&footage).is_err());
    assert!(firefight::paths::remove_own_dir(&home).is_err());
    firefight::paths::discard_partial(&rec);
    assert!(rec.exists());

    // Exports: never over an existing video (seen or not), never over a known recording, text files are fine.
    assert!(firefight::export::write_text(&rec, "x").is_err());
    assert!(firefight::export::guard_output(&footage.join("new.mp4")).is_ok());
    // Hayden's music and sound effects (1.2) are never written over either.
    let song = footage.join("theme.wav");
    std::fs::write(&song, b"pretend song").unwrap();
    assert!(firefight::export::write_text(&song, "x").is_err());
    assert_eq!(std::fs::read(&song).unwrap(), b"pretend song");
    assert!(firefight::media::pipeline::is_audio(&song) && !firefight::media::pipeline::is_media(&song));
    let xml = footage.join("cut.xml");
    firefight::export::write_text(&xml, "<xmeml/>").unwrap();
    assert_eq!(std::fs::read_to_string(&xml).unwrap(), "<xmeml/>");

    // Cinematic Open's overlays: only files named as its own, never a recording, song or any other file.
    let png = footage.join("Ep 4 - Cinematic Open - Version 1 - card 1.png");
    firefight::export::write_generated(&png, b"\x89PNG").unwrap();
    firefight::export::write_generated(&png, b"\x89PNG again").unwrap();
    assert_eq!(std::fs::read(&png).unwrap(), b"\x89PNG again");
    let mine = footage.join("my thumbnail.png");
    std::fs::write(&mine, b"his image").unwrap();
    assert!(firefight::export::write_generated(&mine, b"x").is_err());
    assert_eq!(std::fs::read(&mine).unwrap(), b"his image");
    assert!(firefight::export::write_generated(&rec, b"x").is_err());
    assert!(firefight::export::write_generated(&footage.join("a - Cinematic Open.wav"), b"x").is_err());
    assert!(!footage.join("a - Cinematic Open.wav").exists());
    assert_eq!(std::fs::read(&rec).unwrap(), b"pretend recording");

    // Project saves only write .firefight files.
    assert!(firefight::project::save(&footage.join("session.mp4"), "{}").is_err());
    assert!(firefight::project::save(&rec, "{}").is_err());
    assert_eq!(std::fs::read(&rec).unwrap(), b"pretend recording");

    let _ = std::fs::remove_dir_all(&footage);
    let _ = std::fs::remove_dir_all(&home);
}

/// §1.2 / §11.5: the Tauri side can't reach the network or the file system on the page's behalf. The one exception
/// Hayden approved (DEVLOG 36) is the update check, which is checked separately below.
#[test]
fn webview_has_no_network_shell_or_fs_permissions() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap()).unwrap();
    let csp = conf["app"]["security"]["csp"].as_str().expect("a CSP must be set");
    let directive = |name: &str| csp.split(';').map(str::trim).find(|d| d.starts_with(&format!("{name} "))).unwrap_or_else(|| panic!("CSP has no {name}")).to_string();
    assert_eq!(directive("default-src"), "default-src 'self'");
    for d in ["connect-src", "img-src", "media-src", "script-src", "font-src", "style-src", "worker-src"] {
        for src in directive(d).split_whitespace().skip(1) {
            let ok = src.starts_with('\'') || matches!(src, "data:" | "blob:" | "ipc:" | "http://ipc.localhost" | "http://127.0.0.1:*");
            assert!(ok, "{d} allows {src}: only the app itself and the loopback media server may be reached");
        }
    }
    assert!(directive("script-src").split_whitespace().all(|s| s != "'unsafe-eval'" && s != "'unsafe-inline'"));
    assert_eq!(directive("frame-src"), "frame-src 'none'");
    let cap = std::fs::read_to_string(root.join("capabilities/default.json")).unwrap();
    for bad in ["http:", "shell:", "fs:", "opener:", "updater:", "process:"] {
        assert!(!cap.contains(bad), "capability {bad} must not be granted");
    }
    let cargo = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
    for bad in ["reqwest", "tauri-plugin-http", "tauri-plugin-shell", "tauri-plugin-fs", "ureq", "hyper-tls", "rustls", "tauri-plugin-process"] {
        assert!(!cargo.contains(bad), "{bad} would let the app reach the network or the disk on the page's behalf");
    }
}

/// DEVLOG 36: the update check is the app's only network use. It goes to one fixed HTTPS address (the public
/// installers repo), installs only builds signed with Firefight's key for the version they claim, never downgrades,
/// and only Rust code in update.rs can drive it: the page gets no updater permission and can't change the address.
#[test]
fn the_update_check_is_the_only_network_use_and_is_locked_down() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(root.join("tauri.conf.json")).unwrap()).unwrap();
    let plugins = conf["plugins"].as_object().expect("plugins config");
    assert_eq!(plugins.keys().collect::<Vec<_>>(), ["updater"], "only the updater is configured");
    let up = plugins["updater"].as_object().unwrap();
    let mut keys: Vec<&str> = up.keys().map(String::as_str).collect();
    keys.sort();
    assert_eq!(keys, ["endpoints", "pubkey", "requireSignedVersion", "windows"], "no dangerous*, allowDowngrades or other switches");
    assert_eq!(up["endpoints"], serde_json::json!(["https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest/download/latest.json"]));
    assert_eq!(up["requireSignedVersion"], true);
    assert_eq!(up["windows"], serde_json::json!({ "installMode": "passive" }));
    let key = String::from_utf8(base64_decode(up["pubkey"].as_str().unwrap())).unwrap();
    assert!(key.starts_with("untrusted comment: minisign public key"), "a real minisign public key");

    let cargo = std::fs::read_to_string(root.join("Cargo.toml")).unwrap();
    assert!(cargo.lines().any(|l| l.trim() == r#"tauri-plugin-updater = "2""#), "the updater with its default (rustls) features only");

    // Only update.rs drives the updater (lib.rs registers it) and only update.rs names an internet address.
    let mut files = Vec::new();
    rust_files(&src_dir(), &mut files);
    for f in &files {
        let rel = f.strip_prefix(src_dir()).unwrap().to_string_lossy().replace('\\', "/");
        let code = app_code(f);
        if rel != "update.rs" && rel != "lib.rs" {
            assert!(!code.contains("tauri_plugin_updater") && !code.contains("UpdaterExt"), "{rel} must not use the updater");
        }
        if rel != "update.rs" {
            for (i, _) in code.match_indices("https://") {
                let rest = &code[i..];
                assert!(rest.starts_with("https://tauri.localhost"), "{rel} names an internet address: {}", &rest[..rest.len().min(60)]);
            }
        }
    }
    let upd = std::fs::read_to_string(src_dir().join("update.rs")).unwrap();
    // The commands take no address: the page can only say "check" or "install".
    for sig in ["pub async fn update_check(app: AppHandle) -> UpdateInfo", "pub async fn update_install(app: AppHandle, progress: Channel<Progress>)"] {
        assert!(upd.contains(sig), "update command signature changed: {sig}");
    }
    assert!(!upd.contains(".endpoints(") && !upd.contains(".pubkey(") && !upd.contains("version_comparator") && !upd.contains("restore_update"), "update.rs must use the configured address, key and version rule");
}

fn base64_decode(s: &str) -> Vec<u8> {
    let val = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'+' => 62,
        _ => 63,
    };
    let b: Vec<u8> = s.bytes().filter(|&c| c != b'=').map(val).collect();
    b.chunks(4)
        .flat_map(|c| {
            let n = c.iter().enumerate().fold(0u32, |a, (i, &v)| a | (v as u32) << (18 - 6 * i));
            [(n >> 16) as u8, (n >> 8) as u8, n as u8].into_iter().take(c.len() - 1)
        })
        .collect()
}
