//! Updates: Firefight's one use of the internet, approved by Hayden (DEVLOG decision 36).
//!
//! When he allows it (Settings → Updates, on by default), the installed Windows app asks the public installers repo
//! whether a newer build exists. It sends nothing of his: a plain HTTPS request for `latest.json`, with no project,
//! recording, path or word in it. An update is downloaded only when he presses Update, and installed only if its
//! signature matches the public key built into this app (only CI holds the private half) and names the version it
//! was signed for, so an old build can't be passed off as a new one.
//!
//! The address is fixed here and in `tauri.conf.json`. The page can only say "check" or "install"; it can't point
//! the updater anywhere else, and the updater plugin is not exposed to the page at all (no `updater:` permission).
use serde::Serialize;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Where updates come from: the public repo that holds only signed installers (never code or footage).
pub const ENDPOINT: &str = "https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest/download/latest.json";
/// The page Hayden can open himself for the portable copy, which can't update in place.
pub const PAGE: &str = "github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest";

/// Which kind of copy this is decides what updating can do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Installed with the Windows installer: check, download and install.
    Installed,
    /// The portable zip: check only (the installer would put a second copy in AppData).
    Portable,
    /// `tauri dev` or a debug build: never checks.
    Dev,
    /// Linux and other test builds: Firefight's updates are for Windows.
    NotWindows,
}

pub fn mode() -> Mode {
    if cfg!(debug_assertions) {
        return Mode::Dev;
    }
    if !cfg!(windows) {
        return Mode::NotWindows;
    }
    let portable = std::env::current_exe().ok().and_then(|e| e.parent().map(crate::paths::portable_root)).flatten().is_some();
    if portable {
        Mode::Portable
    } else {
        Mode::Installed
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum UpdateInfo {
    /// This is the newest version.
    Latest { current: String },
    Available { current: String, version: String, notes: String, date: Option<String>, can_install: bool, page: String },
    /// This copy doesn't take updates (and nothing was sent).
    Unsupported { reason: String },
    /// The check didn't work; Firefight carries on as normal.
    Failed { reason: String, detail: String },
}

/// The update found by the last check, waiting for Hayden to press Update.
#[derive(Default)]
pub struct Pending(pub parking_lot::Mutex<Option<Update>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub got: u64,
    pub total: Option<u64>,
    /// "downloading", then "installing" (Firefight closes, the installer runs, Firefight reopens).
    pub stage: &'static str,
}

fn unsupported(m: Mode) -> Option<UpdateInfo> {
    let reason = match m {
        Mode::Dev => "This is a development build: it doesn't check for updates.",
        Mode::NotWindows => "Updates are for Firefight for Windows.",
        _ => return None,
    };
    Some(UpdateInfo::Unsupported { reason: reason.into() })
}

/// Turns the updater's answer into what the interface shows.
pub fn describe(current: &str, found: Result<Option<Update>, tauri_plugin_updater::Error>, m: Mode) -> (UpdateInfo, Option<Update>) {
    match found {
        Ok(None) => (UpdateInfo::Latest { current: current.into() }, None),
        Ok(Some(u)) => {
            let info = UpdateInfo::Available {
                current: current.into(),
                version: u.version.clone(),
                notes: u.body.clone().unwrap_or_default(),
                date: u.date.map(|d| d.to_string()),
                can_install: m == Mode::Installed,
                page: PAGE.into(),
            };
            (info, Some(u))
        }
        Err(e) => (
            UpdateInfo::Failed { reason: "Couldn't check for updates (no internet, or the update page didn't answer). Firefight works the same without it.".into(), detail: e.to_string() },
            None,
        ),
    }
}

pub fn current_version<R: Runtime>(app: &AppHandle<R>) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> UpdateInfo {
    let m = mode();
    if let Some(u) = unsupported(m) {
        return u;
    }
    let current = current_version(&app);
    let found = match app.updater_builder().timeout(Duration::from_secs(30)).build() {
        Ok(up) => up.check().await,
        Err(e) => Err(e),
    };
    let (info, update) = describe(&current, found, m);
    *app.state::<Pending>().0.lock() = update;
    info
}

/// Downloads the update found by the last check, checks its signature, then hands over to the installer, which closes
/// Firefight, installs quietly with a progress bar and opens Firefight again. The interface saves the project first.
#[tauri::command]
pub async fn update_install(app: AppHandle, progress: Channel<Progress>) -> Result<(), String> {
    if mode() != Mode::Installed {
        return Err("This copy of Firefight can't update itself. Download the new version from the releases page.".into());
    }
    let update = app.state::<Pending>().0.lock().clone().ok_or("Check for updates first.")?;
    let mut got = 0u64;
    let mut last = 0u64;
    let bytes = update
        .download(
            |n, total| {
                got += n as u64;
                // About every 1 MB: plenty for a smooth bar without flooding the page.
                if got - last >= 1 << 20 || Some(got) == total {
                    last = got;
                    let _ = progress.send(Progress { got, total, stage: "downloading" });
                }
            },
            || {},
        )
        .await
        .map_err(|e| format!("The update didn't download or its signature didn't match, so nothing was installed. ({e})"))?;
    let _ = progress.send(Progress { got, total: Some(got), stage: "installing" });
    crate::project::end_session();
    // On Windows this starts the installer and closes Firefight; it only returns if that failed.
    update.install(bytes).map_err(|e| format!("The installer didn't start, so nothing changed. ({e})"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_build_never_checks() {
        // Unit tests are debug builds; the Linux release build used by the GUI smoke is NotWindows. Neither reaches
        // the network.
        assert_eq!(mode(), Mode::Dev);
        assert!(matches!(unsupported(Mode::Dev), Some(UpdateInfo::Unsupported { .. })));
        assert!(matches!(unsupported(Mode::NotWindows), Some(UpdateInfo::Unsupported { .. })));
        assert_eq!(unsupported(Mode::Installed), None);
        assert_eq!(unsupported(Mode::Portable), None);
    }

    #[test]
    fn the_interface_gets_plain_tagged_answers() {
        let v = serde_json::to_value(UpdateInfo::Available { current: "1.1.3".into(), version: "1.1.4".into(), notes: "n".into(), date: None, can_install: false, page: PAGE.into() }).unwrap();
        assert_eq!(v["status"], "available");
        assert_eq!(v["canInstall"], false);
        assert_eq!(v["version"], "1.1.4");
        let (f, none) = describe("1.1.3", Err(tauri_plugin_updater::Error::EmptyEndpoints), Mode::Installed);
        assert!(none.is_none());
        assert!(matches!(f, UpdateInfo::Failed { .. }));
        assert_eq!(describe("1.1.3", Ok(None), Mode::Installed).0, UpdateInfo::Latest { current: "1.1.3".into() });
    }

    #[test]
    fn the_endpoint_is_the_public_installers_repo_over_https() {
        assert!(ENDPOINT.starts_with("https://github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/"));
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let eps = conf["plugins"]["updater"]["endpoints"].as_array().unwrap();
        assert_eq!(eps.len(), 1);
        assert_eq!(eps[0], ENDPOINT);
    }
}
